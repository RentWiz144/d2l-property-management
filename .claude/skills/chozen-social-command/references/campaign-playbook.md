# Campaign Tracking Playbook

The point of tracking is a compounding memory of what works, so each dollar of eventual ad spend lands on proven content. No post ships untagged. Tracking covers the **whole mix**: social posts, emails, listings, partner links, events, and ads all carry the campaign tag, so acquisitions can be traced to the channel that earned them (see `marketing-mix.md` for each channel's attribution method).

## Campaign tags

Format: `cz-<yyyymm>-<campaign>` for the campaign, plus `-<variant>` for each experiment arm.

- `cz-202608-dropteaser` — the campaign
- `cz-202608-dropteaser-a` / `cz-202608-dropteaser-b` — arms A and B of its experiment
- `cz-202609-evergreen` — non-experiment content still gets a tag (one arm, same tag as the campaign)

UTMs on every link:
- `utm_campaign=<arm tag>` (or the campaign tag for non-social channels, which aren't split by arm)
- `utm_medium=<social|email|sms|search|marketplace|paid|partner|pr|event|outreach>`. These are the same values as `mix[].channel` in `marketing-mix.md`, except `storefront`, which is a destination, not a source.
- `utm_source=<instagram|tiktok|facebook|threads|youtube|newsletter|partner-name|...>`
- `utm_content=<platform>-<yyyymmdd-hhmm>`: one value per post, so per-post acquisitions can be told apart.

Where a link can't carry UTMs (organic search, Etsy-internal traffic, in-person), use the fallback listed for that channel in `marketing-mix.md`: a referrer report, platform stats, or a unique discount code. If none is available, the channel is UNMEASURED.

The tag goes in: the ledger entry, the UTM values, and (where a scheduler supports labels/notes) the post's internal label. Never in the public caption.

## The ledger

Keep one ledger file per brand at `chozen-social/campaign-ledger.json` in Amoz's workspace (create it on first use; if a Drive/file connector is the norm for his files, keep it there instead — one canonical copy, not both).

The example below is illustrative structure, not real data.

```json
{
  "campaigns": [
    {
      "campaign": "cz-202608-dropteaser",
      "plan_owner": "chozen-cmo",
      "objective": "120 email sign-ups by 2026-08-28",
      "acquisition_metric": "email_signups",
      "mix": [
        { "channel": "social", "job": "attention + drive to waitlist", "hands_off_to": "email" },
        { "channel": "email", "job": "waitlist capture + countdown sequence", "hands_off_to": "storefront" },
        { "channel": "event", "job": "QR table capture at church event", "hands_off_to": "email" }
      ],
      "mix_rationale": null,
      "experiment": {
        "variable": "hook",
        "hypothesis": "Scarcity hook beats scripture-first hook for drop teasers",
        "primary_metric": "clicks"
      },
      "arms": [
        {
          "tag": "cz-202608-dropteaser-a",
          "posts": [
            {
              "platform": "instagram",
              "scheduled_for": "2026-08-18T19:30:00-04:00",
              "utm_content": "instagram-20260818-1930",
              "caption_first_line": "Only 44 of these exist.",
              "status": "scheduled",
              "results": { "pulled_at": null, "reach": null, "engagements": null, "clicks": null, "follows": null, "acquisitions": null }
            }
          ],
          "creative_verdict": null
        }
      ],
      "acquisitions_by_channel": { "social": null, "email": null, "event": null },
      "verdict": null,
      "learnings": null
    }
  ]
}
```

### Field definitions

| Field | Type | Written | Rule |
|---|---|---|---|
| `campaign` | string | plan time | `cz-<yyyymm>-<campaign>` |
| `plan_owner` | `"chozen-cmo"` \| `null` | plan time | `null` only for a content calendar (social only) |
| `objective` | string \| `null` | plan time | outcome + number + date; `null` only for a content calendar |
| `acquisition_metric` | `"orders"` \| `"email_signups"` \| `"sms_signups"` \| `"deals"` \| `null` | plan time | `null` only for a content calendar |
| `mix` | array of `{channel, job, hands_off_to}` | plan time | `channel` and `hands_off_to` use the channel values in `marketing-mix.md` (`hands_off_to` may also be `storefront`). Gate: ≥2 entries, ≥1 of `email`/`sms`/`storefront`. A content calendar has exactly `[{"channel":"social",...}]`. |
| `mix_rationale` | string \| `null` | plan time | required (non-null) when `mix` has exactly 2 entries |
| `experiment` | `{variable, hypothesis, primary_metric}` \| `null` | before any results | `primary_metric`: `"reach"` \| `"engagement_rate"` \| `"clicks"`. `null` = no experiment. |
| `arms[]` | array of `{tag, posts[], creative_verdict}` | plan time | 1 arm if no experiment, 2–3 if experiment |
| `posts[].results.acquisitions` | integer \| `"UNMEASURED"` \| `null` | review | attributed via `utm_content`; `null` = not pulled yet |
| `creative_verdict` | `"WIN"` \| `"LOSE"` \| `"TIE"` \| `null` | review | arms only; `null` if no experiment |
| `acquisitions_by_channel` | object: `{<mix channel>: integer \| "UNMEASURED" \| null}` | review | one key per `mix` entry; never estimated |
| `verdict` | `"SCALE"` \| `"ITERATE"` \| `"KILL"` \| `"UNMEASURED"` \| `null` | review | campaign level; always `null` for a content calendar |
| `learnings` | string \| `null` | review | one plain sentence a future session can act on |

Rules:
- Write `objective`, `acquisition_metric`, `mix`, `mix_rationale`, and `experiment.hypothesis` BEFORE results exist. A hypothesis written after the fact is a story, not a test.
- When results are pulled, fill them with real numbers and stamp `pulled_at`. Never leave estimated numbers in the ledger; use `"UNMEASURED"` for data that couldn't be obtained.

## Judging rules

There are two levels, and they never substitute for each other.

**1. Creative verdict (per arm, social metric).** This decides which creative becomes the next control.
- **Primary metric:** `experiment.primary_metric` (reach, engagement rate, or clicks).
- **Baseline:** the account's median engagement rate over the trailing 30 days on that platform, computed from pulled analytics. If unavailable, say so and compare arms only to each other.
- **Settle windows:** IG/FB/Threads 48h; TikTok/YouTube 72h+. Don't judge early; early TikTok numbers routinely invert.
- **Winner threshold:** ≥25% gap on the primary metric between arms → `WIN`/`LOSE`. Below that, `TIE`: rerun with a sharper variant or move on.
- **KILL discipline for content angles:** two consecutive below-baseline rounds for an angle → stop making it and note why in `learnings`.

**2. Campaign verdict (acquisition metric).** This is the only level that can make anything eligible for spend.
- **SCALE:** the acquisition objective is met by its date, with acquisitions measured. If a previous comparable campaign exists in the ledger, also ≥20% above its total.
- **ITERATE:** 50–99% of the objective, or strong creative results with weak acquisitions. Say what to change, in which channel.
- **KILL:** under 50% of the objective in two consecutive campaigns of the same type. Stop and record why in `learnings`.
- **UNMEASURED:** the acquisition metric couldn't be obtained. It is not SCALE, and it is not spend-eligible. Say what data is missing and how to get it next time.
- **Content calendars** (social only) get creative verdicts only, never a campaign verdict.

## From organic winner → paid campaign

1. Boost content only when **all three** hold: its arm's `creative_verdict` is `WIN`, its campaign `verdict` is `SCALE`, and `chozen-cmo`'s paid stage rule allows it (no cold paid below $5K/mo; warm retargeting only at $5K/mo).
2. Recommend a small first budget and a single audience per test; one variable discipline applies to paid too.
3. Frame paid recommendations as options with expected cost — the spend decision is Amoz's (loop in chozen-cfo for material amounts).

## Weekly review format

```
# ChoZen Social — Week of <date>
## Acquisition  (each campaign's acquisition metric vs objective → campaign verdict)
## Mix check  (acquisitions by channel in each campaign's mix, with source per channel: Shopify UTM/code report, email tool, Etsy stats, or Amoz's numbers; UNMEASURED where none)
## Social scoreboard  (per platform: posts, reach, eng rate vs 30-day baseline, follows, clicks)
## Best post of the week  (what it was + WHY it likely won)
## Experiments  (each: hypothesis → numbers → creative verdict)
## Next week  (top 2 changes from the data. At least one is a non-social channel move, unless the data shows social is the bottleneck; if so, say why.)
```
