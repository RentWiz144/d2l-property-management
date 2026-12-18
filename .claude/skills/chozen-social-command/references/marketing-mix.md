# Marketing Mix Doctrine

> Social media is part of marketing. Marketing is much bigger than social media.

Social builds attention, relationship, and brand perception. It is **not** a customer-acquisition plan on its own. Conversations are not customers. Every ChoZen plan reaches the right audience, through the right channels, with the right message, at the right time. That takes a **mix**.

Not every channel is used every time. But a plan that relies on one channel and expects it to do everything is not a strategy.

**Ownership.** Marketing, campaign, launch, and drop plans belong to **`chozen-cmo`**. It decides the channels, priorities, and order. This file is the shared **mix gate** every plan is checked against. `chozen-social-command` applies it on the social side: it checks that the posts it schedules serve a plan that passes the gate, and it labels social-only work honestly.

## The channels and their jobs

Pick channels by the job the campaign needs done, not by habit. Use only paths that are actually live; confirm with Amoz when unsure.

| Channel (`mix[].channel` value) | Primary job | Example ChoZen paths | Measured by | Attribution (`utm_medium` or fallback) |
|---|---|---|---|---|
| **social** | Attention, relationship, proof, perception | IG, TikTok, FB, Threads, YouTube | Reach, engagement rate, link clicks | `utm_medium=social` |
| **email** / **sms** (owned capture) | Turn attention into an audience ChoZen can reach again; drive drop and repeat sales | Waitlist, drop/launch sequences (`marketing:email-sequence`). Confirm a list and sending tool exist first; if none, building the list is the first job. | Sign-ups, click rate, revenue per send | `utm_medium=email` / `sms` |
| **storefront** (owned capture) | Where orders and sign-up forms live | Shopify store | Orders, conversion rate, sign-ups | Destination, not a source. Orders are attributed to the channel that sent them via UTM or discount code |
| **search** | Capture people already looking | Product pages, blog content (`chozen-blog-seo`, `searchfit-seo:*`) | Organic sessions, conversions | Organic search can't carry UTMs: use the store's referrer/"organic search" report; if unavailable, mark UNMEASURED |
| **marketplace** | Borrow existing buyer traffic | Etsy (`chozen-etsy-ops`) | Listing views, orders | Etsy's own stats and orders; Etsy-internal traffic can't carry UTMs |
| **paid** | Buy reach behind proven creative | Meta/TikTok/Google ads (`chozen-cmo`, `adspirer-ads-agent:*`) | CPA, ROAS, cost per sign-up | `utm_medium=paid`. **Stage rule (from `chozen-cmo`): no cold paid below $5K/mo; at $5K/mo, warm retargeting only.** Below $5K/mo, paid does not count toward the gate. |
| **partner** | Borrow trust from someone the audience already follows | Churches/ministries, aligned creators, collabs | Referred sessions, code redemptions | `utm_medium=partner` + unique discount code per partner |
| **pr** | Credibility and third-party validation | Podcasts, local press, faith/community outlets | Mentions, referral traffic | `utm_medium=pr` where a link is possible; otherwise a unique code or UNMEASURED |
| **event** | Deepen relationship, sell directly | Pop-ups, conferences, church events | Sales at event, sign-ups captured | `utm_medium=event` on the QR code + an event-only code |
| **outreach** | Targeted 1:1 or 1:few asks (wholesale, collabs) | `chozen-cold-outreach` | Replies, deals | `utm_medium=outreach` on links; deals logged by hand |

## Mix rules (the gate)

Every campaign plan (a launch, a drop, a monthly push, anything that will get budget) passes all four before it ships:

1. **Objective first.** Name the business outcome, a number, and a date (e.g. "120 email sign-ups by 2026-08-28"). Engagement is a leading signal, never the objective.
2. **At least two channels, one of them owned capture.** Owned capture means `email`, `sms`, or `storefront`. Social can be the other channel. A third channel is optional. When the plan uses exactly two, it says why more aren't needed now, in one line, **at plan time** (`mix_rationale` in the ledger). Channels count once each: the storefront is owned capture, never also a "reach" channel. Paid counts only at the stage the paid rule allows.
3. **Every channel has a job and a hand-off.** State what each channel does and where it sends people next (e.g. TikTok → link-in-bio → waitlist → launch email → storefront). A channel with no hand-off is a dead end.
4. **One acquisition metric across the mix.** Pick one of `orders`, `email_signups`, `sms_signups`, `deals`. Attribute each channel's contribution per the table above. A channel whose contribution can't be measured is recorded as UNMEASURED, never estimated.

Work that fails the gate is not a marketing plan. Fix it with `chozen-cmo`, or label it **"content calendar (social only)"**. A content calendar still gets scheduled and gets creative verdicts, but never a campaign verdict or spend.

## Gate checklist (pass/fail, run on every plan)

```
[ ] Objective has an outcome, a number, and a date
[ ] Acquisition metric is one of: orders | email_signups | sms_signups | deals
[ ] ≥2 channels, ≥1 of them email / sms / storefront
[ ] Exactly 2 channels → mix_rationale written now (not after results)
[ ] No channel counted twice; paid counted only if the stage rule allows
[ ] Every channel has a job + a hand-off
[ ] Every channel has an attribution method from the table (or is marked UNMEASURED up front)
[ ] Every channel listed is confirmed live (list exists, store live, partner agreed)
```
Any unchecked box = FAIL → back to `chozen-cmo`, or label it a content calendar.

## Plan template

```
# <Campaign> — Marketing Mix Plan                      (owner: chozen-cmo)
Objective: <outcome + number + date>        Acquisition metric: <orders | email_signups | sms_signups | deals>
Audience: <who, where they already are, what they need to hear>
Message: <one core message; per-channel angles below>
Timing: <window; Shabbat gate applied>

| Channel | Job in this campaign | Hand-off to | Key dates | Metric | Attribution | Owner/tool | Cost |
|---|---|---|---|---|---|---|---|
| <owned capture channel> | ... | ... | ... | ... | ... | ... | ... |
| <channel 2> | ... | ... | ... | ... | ... | ... | ... |
| <optional channel 3> | ... | ... | ... | ... | ... | ... | ... |

mix_rationale (required if exactly 2 channels): <one line>
Budget: <recommendation only — spend decisions are Amoz's>
Review: <date> — judge on the acquisition metric, then per-channel contribution
Gate checklist: <paste, all boxes checked>
```

## Worked example (illustrative: structure only, not real data)

```
# Fall drop waitlist — Marketing Mix Plan               (owner: chozen-cmo)
Objective: 120 email sign-ups by 2026-08-28        Acquisition metric: email_signups
Audience: faith-rooted buyers who already follow ChoZen on IG/TikTok, plus church-event attendees
Message: "Chosen for a reason": founder testimony leads; the drop is the invitation
Timing: 2026-08-10 → 2026-08-28; no slots Fri 18:00 → Sat 20:00

| Channel | Job | Hand-off to | Key dates | Metric | Attribution | Owner/tool | Cost |
|---|---|---|---|---|---|---|---|
| email | Waitlist capture + countdown sequence | storefront | form live 08-10; sends 08-21, 08-27 | sign-ups | utm_medium=email | marketing:email-sequence | $0 |
| social | Testimony teasers driving to waitlist | email | 3 posts/wk, 08-10 → 08-27 | link clicks → sign-ups | utm_medium=social, utm_content per post | chozen-social-command | $0 |
| event | QR table capture at church event | email | 08-17 | sign-ups captured | utm_medium=event + code EVENT817 | Amoz | table fee |

mix_rationale: n/a (3 channels)
Budget: no paid (below $5K/mo stage rule)
Review: 2026-08-29 — sign-ups vs 120, then split by channel
Gate checklist: all 8 boxes checked. Email list + sending tool confirmed live with Amoz on <date>.
```

## Anti-patterns to call out

- "Post more and the sales will come." No owned capture, no hand-off.
- Calling a high-engagement post a win when it drove zero clicks, sign-ups, or sales.
- Boosting a post as the only paid move, with no landing page or list capture behind it.
- Every channel carrying the identical message and timing. The mix is many jobs, not one post copied.
- Adding channels for completeness. Two channels with clear jobs beat five with none.
